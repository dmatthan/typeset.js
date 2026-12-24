/** The reader's input: keys, the wheel and trackpad, and the pointer (mouse, pen or finger).
 *  - Space turns all the columns in view, an arrow key one. Key repeat is ignored. A held key
 *    glides, unless motion is reduced, which is the default.
 *  - A mouse wheel turns one column for each notch, a trackpad one for each swipe (wheel.ts).
 *  - A drag moves the track 1:1 and lands on the nearest column. A push of less than a column goes
 *    on to the next.
 *  - A mouse click on the text does nothing. A tap in the outer fifth of the page turns it.
 *  - Text is selected as on any page: by dragging with the mouse, or by holding a finger on it.
 *    While text is selected, a tap only clears the selection.
 *  - In a book that turns from right to left, input that names a side is mirrored. The up and down
 *    keys and Space are not.
 *  - In a box, vertical swipes and scrolling belong to the host page.
 *  The tests are turning, selection, direction and package-scroll (.spec.ts, in app/tests). */
import { features } from '../core/embed';
import { ui } from '../state.svelte';
import { pointAt } from './selection';
import { Wheel } from './wheel';
import type { Reader } from './reader.svelte';
import type { Cursor } from './cursor';

/** The keys that turn the page: the direction, and whether they turn all the columns in view or
 *  one. Space turns all of them, and back with Shift. */
const TURNS: Partial<Record<string, readonly [1 | -1, boolean]>> = {
  ArrowRight: [1, false],
  ArrowDown: [1, false],
  l: [1, false],
  j: [1, false],
  PageDown: [1, true],
  ArrowLeft: [-1, false],
  ArrowUp: [-1, false],
  h: [-1, false],
  k: [-1, false],
  PageUp: [-1, true],
};
/** The keys that name a side. In a book that turns from right to left, they go the other way. */
const SIDES = new Set(['ArrowRight', 'ArrowLeft', 'l', 'h']);
/** The keys while a paragraph is chosen with the keyboard (V, cursor.ts). */
const CURSOR: Partial<Record<string, (c: Cursor) => void>> = {
  j: c => c.move(1),
  ArrowDown: c => c.move(1),
  k: c => c.move(-1),
  ArrowUp: c => c.move(-1),
  x: c => c.highlight(false),
  h: c => c.highlight(false),
  Enter: c => c.highlight(false),
  ' ': c => c.highlight(false),
  n: c => c.highlight(true),
  o: c => c.open(),
  Escape: c => c.end(),
  v: c => c.end(),
};
/** The keys that end the choice of a paragraph and turn the page. */
const ENDS_CHOICE = new Set(['l', 'ArrowRight', 'ArrowLeft']);

/** Times in ms. */
const CRUISE_AFTER = 260; // a key held for longer glides
const HOLD = 450; // a finger down for longer is not a tap: the system selects text
const GESTURE = 200; // a gesture of the wheel ends when no event comes for this long
const SETTLED = 300; // the menu appears when a finger's selection has not changed for this long

export class ReaderInput {
  private keyHeld: string | null = null;
  private keyHoldT = 0;

  constructor(private r: Reader) {
    this.bind();
  }

  /** The type of the pointer last pressed on the page ('mouse', 'touch' or 'pen'). */
  private pointer = '';

  /** The browser's selection as a range in the book, with the box that the menu must not cover, in
   *  the stage's coordinates. Null if no text of the book is selected. `finger` is true for a
   *  selection made by touch, beside which the system shows its own menu. */
  private selected(finger: boolean) {
    const s = getSelection();
    // A click between two words of a justified line can select a space. A selection of spaces alone
    // does not count.
    if (!s || s.isCollapsed || !s.rangeCount || !this.r.opened || !s.toString().trim()) return null;
    const { strip } = this.r.opened,
      r0 = s.getRangeAt(0);
    const a = pointAt(strip, r0.startContainer, r0.startOffset),
      z = pointAt(strip, r0.endContainer, r0.endOffset);
    if (!a || !z || (a[0] === z[0] && a[1] === z[1] && a[2] === z[2])) return null;
    const box = r0.getBoundingClientRect(),
      st = this.r.stage.getBoundingClientRect();
    return {
      x: box.left + box.width / 2 - st.left,
      y: box.top - st.top,
      b: box.bottom - st.top,
      finger,
      sel: { a, z },
      ann: null,
    };
  }
  /** The selection as a range in the book, for the host page. */
  selection() {
    return this.selected(false)?.sel ?? null;
  }
  /** Whether text of the book is selected. */
  private selecting() {
    const s = getSelection();
    return !!s && !s.isCollapsed && !!s.anchorNode && this.r.stage.contains(s.anchorNode);
  }

  /** Converts a direction on the screen (1 right, −1 left) to a direction in the book. */
  private way<T extends number>(right: T): T {
    return (this.r.M.rtl ? -right : right) as T;
  }

  private zoneAt(clientX: number): 'prev' | 'next' | 'focus' {
    const M = this.r.M,
      x = clientX - this.r.stage.getBoundingClientRect().left;
    const l = M.x0 - M.G / 2,
      r = M.x0 + M.focusW + M.G / 2;
    if (x >= l && x <= r) return 'focus';
    return this.way(x > r ? 1 : -1) > 0 ? 'next' : 'prev';
  }

  /** Handles a key. Returns false if the key has no meaning here. */
  key(e: KeyboardEvent): boolean {
    const k = e.key;
    // While a paragraph is chosen, only the keys of `CURSOR` work. Those of `ENDS_CHOICE` end the
    // choice and turn the page. All others are ignored.
    if (this.r.cursor.active) {
      const act = CURSOR[k];
      if (act) {
        act(this.r.cursor);
        return true;
      }
      if (!ENDS_CHOICE.has(k)) return true;
      this.r.cursor.end();
    }
    const turn = k === ' ' ? ([e.shiftKey ? -1 : 1, true] as const) : TURNS[k];
    if (turn) {
      this.turnBy(e, SIDES.has(k) ? this.way(turn[0]) : turn[0], turn[1]);
      return true;
    }
    return this.other(k);
  }

  /** Turns all the columns in view (`whole`) or one. If the key is held, the page glides until it
   *  is released. Key repeat does nothing. */
  private turnBy(e: KeyboardEvent, d: 1 | -1, whole: boolean) {
    if (e.repeat) return;
    const k = e.key;
    this.keyHeld = k;
    this.r.step(d, whole ? undefined : 1);
    clearTimeout(this.keyHoldT);
    this.keyHoldT = window.setTimeout(() => {
      if (this.keyHeld === k && !ui.dialog && !ui.contents) this.r.motion.cruise(d);
    }, CRUISE_AFTER);
  }

  /** The keys of an open search while its field does not have the focus: N and Shift+N go through
   *  the results, and Escape ends the search. */
  private other(k: string): boolean {
    const f = this.r.finder;
    if (f.open && (k === 'n' || k === 'N') && f.hits.length) k === 'n' ? f.next() : f.prev();
    else if (f.open && k === 'Escape') f.hide();
    else return false;
    return true;
  }

  keyUp(e: KeyboardEvent) {
    if (this.keyHeld && (e.key === this.keyHeld || e.key.toLowerCase() === this.keyHeld.toLowerCase())) {
      this.keyHeld = null;
      clearTimeout(this.keyHoldT);
      this.r.motion.release();
    }
  }

  blur() {
    this.keyHeld = null;
    clearTimeout(this.keyHoldT);
    this.r.motion.release();
  }

  /** The elements in the text that react to a click, and what they do. */
  private targets: [string, (el: HTMLElement) => void][] = [
    ['a.nr', el => this.r.references.openNote(+el.dataset.n!, el)],
    ['a.xr', el => this.r.references.follow(el.dataset.b!)],
    ['a.ur', el => this.r.references.openLink(el.dataset.u!)],
    ['figure.img', el => this.r.references.openImage(+el.dataset.i!, el)],
    ['.nd', el => this.openNote(el.dataset.a!)],
  ];
  /** Opens a highlight's note in its dialog. The click is always reported to the host page, which
   *  may show the note itself when the reader's highlights are turned off. */
  private openNote(id: string) {
    this.r.onPress?.(id);
    if (!features.highlights) return;
    ui.chip = null;
    ui.noteFor = id;
    ui.dialog = 'note';
  }
  /** Handles a click on one of `targets` or on a highlight. Returns false if there was none. */
  private opens(t: EventTarget | null, x: number, finger: boolean): boolean {
    for (const [sel, run] of this.targets) {
      const el = (t as Element | null)?.closest?.(sel) as HTMLElement | null;
      if (el) {
        run(el);
        return true;
      }
    }
    return this.highlightMenu(t, x, finger);
  }
  /** Opens the menu of a highlight that was clicked. The menu must not cover any part of the
   *  highlight in that column. After a tap it is placed above or below the text, as for a
   *  selection. Search results (`h5`, `h6`) are not highlights. */
  private highlightMenu(t: EventTarget | null, x: number, finger: boolean): boolean {
    const mark = (t as Element | null)?.closest?.('mark.hl:not(.h5):not(.h6)') as HTMLElement | null;
    if (!mark) return false;
    this.r.onPress?.(mark.dataset.a!);
    // With the reader's highlights turned off, the host page may show a menu of its own.
    if (!features.highlights) return true;
    const stage = this.r.stage,
      r = stage.getBoundingClientRect(),
      col = mark.closest('.col') ?? stage;
    const ms = [...col.querySelectorAll(`mark[data-a="${CSS.escape(mark.dataset.a!)}"]`)].map(m =>
      m.getBoundingClientRect(),
    );
    ui.chip = {
      x: x - r.left,
      y: Math.min(...ms.map(m => m.top)) - r.top,
      b: Math.max(...ms.map(m => m.bottom)) - r.top,
      finger,
      sel: null,
      ann: mark.dataset.a!,
    };
    return true;
  }

  /** Whether the target is in an element that scrolls, such as a long note over the page. The wheel
   *  then scrolls that element, and does not turn the page when its end is reached. */
  private scrolls(t: EventTarget | null): boolean {
    for (let e = t as Element | null; e && e !== this.r.stage; e = e.parentElement) {
      const s = getComputedStyle(e);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight) return true;
    }
    return false;
  }

  /** Detects the notches of a wheel and the swipes on a trackpad (wheel.ts). */
  private wheel = new Wheel(d => this.r.motion.notch(d));
  /** The current wheel gesture in a box, and the time of its last event. Whether it is horizontal
   *  is decided when it begins, because the direction varies during a swipe on a trackpad. */
  private gesture = { across: false, t: -Infinity };
  /** Whether a wheel event over a book in a box belongs to the host page. Vertical scrolling
   *  scrolls that page. */
  private forPage(e: WheelEvent): boolean {
    if (!ui.boxed || e.ctrlKey) return false;
    const g = this.gesture;
    if (e.timeStamp - g.t > GESTURE) g.across = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    g.t = e.timeStamp;
    return !g.across;
  }
  private onWheel(e: WheelEvent) {
    if (this.scrolls(e.target) || this.forPage(e)) return;
    e.preventDefault();
    if (!this.r.opened || ui.contents || ui.dialog) return;
    // A pinch on a trackpad comes as a wheel event with `ctrlKey`. It has no effect here.
    if (e.ctrlKey) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1,
      across = ui.boxed || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    // The delta and `wheelDelta` are both mirrored, because `isMouse` compares their signs.
    const legacy = across
      ? this.way((e as WheelEvent & { wheelDeltaX?: number }).wheelDeltaX ?? 0)
      : ((e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0);
    const delta = (across ? this.way(e.deltaX) : e.deltaY) * unit;
    this.wheel.feed({ delta, mode: e.deltaMode, legacy, t: performance.now() });
  }

  private bind() {
    const stage = this.r.stage;
    stage.addEventListener('wheel', e => this.onWheel(e), { passive: false });

    const PTR = new Map<number, { x: number; y: number }>();
    let GS: any = null;
    const cancelPress = () => {
      if (GS) clearTimeout(GS.holdT);
    };
    stage.addEventListener('pointerdown', e => {
      if (ui.contents || !this.r.opened || e.button > 0) return;
      // A note over the page handles its own clicks. They must not turn the page or select text
      // under it.
      if ((e.target as Element).closest?.('.bn')) return;
      // Controls handle their own clicks. Links in the text are handled here.
      const ctl = (e.target as Element).closest?.('textarea, button, input, label, a:not(.nr):not(.xr):not(.ur)');
      if (ctl) return;
      const zone = this.zoneAt(e.clientX);
      // In the text the browser makes the selection, as on any page. A mouse drag there selects and
      // never moves the track. A finger held on a word selects it, with the system's handles and
      // menu, so a touch is captured only when it drags the track.
      const native = e.pointerType === 'mouse' && zone === 'focus';
      const touch = e.pointerType !== 'mouse';
      this.pointer = e.pointerType;
      // A primary pointer going down means that no other pointer is down. The end of an earlier
      // press may not have been reported: iOS may not send it after it has taken over a held finger
      // to select text. Without this, every later tap would count as a second finger.
      if (e.isPrimary && PTR.size) {
        cancelPress();
        if (GS?.dragging) this.r.motion.directEnd();
        GS = null;
        PTR.clear();
      }
      PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!native && !(touch && zone === 'focus'))
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          /* not capturable */
        }
      // A second finger ends what the first began. Gestures with two fingers belong to the system.
      if (PTR.size === 2) {
        cancelPress();
        if (GS?.dragging) this.r.motion.directEnd();
        GS = null;
        return;
      }
      if (PTR.size > 2) return;
      // `down` keeps the target of the press, because a captured pointer reports the stage as the
      // target. With text selected, a tap only clears the selection (`clearing`), as elsewhere in
      // the system. It must not turn the page or drag the track.
      GS = {
        x0: e.clientX,
        y0: e.clientY,
        xl: e.clientX,
        t0: performance.now(),
        zone,
        moved: false,
        dragging: false,
        down: e.target,
        touch,
        native,
        clearing: touch && this.selecting(),
      };
      ui.chip = null;
      if (native || GS.clearing) return;
      if (zone !== 'focus') {
        const d = zone === 'next' ? 1 : -1;
        GS.holdT = setTimeout(() => {
          if (GS && !GS.moved) {
            GS.holding = true;
            this.r.motion.tap(d);
            this.r.motion.cruise(d);
          }
        }, CRUISE_AFTER + 160);
      }
    });
    stage.addEventListener('pointermove', e => {
      if (!PTR.has(e.pointerId) || !GS) return;
      PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (GS.native || GS.clearing) return;
      const dx = e.clientX - GS.x0,
        dy = e.clientY - GS.y0;
      // A finger moves more than a mouse during a tap, so its limit is higher.
      if (!GS.moved && Math.hypot(dx, dy) > (GS.touch ? 12 : 8)) {
        GS.moved = true;
        cancelPress();
        if (GS.holding) return;
        if (Math.abs(dx) >= Math.abs(dy)) {
          GS.dragging = true;
          this.r.motion.directStart();
          GS.xl = GS.x0; // includes the movement up to now
          try {
            stage.setPointerCapture(e.pointerId);
          } catch {
            /* not capturable */
          }
        }
      }
      // The track follows the pointer 1:1.
      if (GS.dragging) {
        this.r.motion.directBy(this.way(-(e.clientX - GS.xl)) / this.r.M.P);
        GS.xl = e.clientX;
      }
    });
    const end = (e: PointerEvent) => {
      if (!PTR.has(e.pointerId)) return;
      PTR.delete(e.pointerId);
      if (!GS) return;
      const g = GS;
      cancelPress();
      GS = null;
      // Text was selected with the mouse: show the menu.
      if (g.native) {
        const sel = this.selected(false);
        if (sel) {
          if (features.highlights) ui.chip = sel;
          return;
        }
      }
      // Text was selected when the finger went down, so a tap clears the selection. A cancelled
      // touch does not: the browser took it over to scroll the host page.
      if (g.clearing) {
        if (!g.moved && e.type !== 'pointercancel') getSelection()?.removeAllRanges();
        return;
      }
      if (g.holding) {
        this.r.motion.release();
        return;
      }
      if (g.dragging) {
        this.r.motion.directEnd();
        return;
      }
      if (e.type === 'pointercancel') return;
      // A long touch on the text is not a tap. The system uses it to select text.
      if (g.touch && g.zone === 'focus' && (performance.now() - g.t0 > HOLD || this.selecting())) return;
      const dy = e.clientY - g.y0;
      if (g.moved) {
        if (Math.abs(dy) > 44) this.r.step(dy < 0 ? 1 : -1);
        return;
      }
      if (g.zone === 'focus' && this.opens(g.down, e.clientX, g.touch)) return;
      // As in other readers on phones, a tap in the outer fifth of the page turns it, and a tap in
      // the middle shows or hides the bar. A mouse click on the text does nothing.
      if (g.touch && g.zone === 'focus') {
        const r = stage.getBoundingClientRect(),
          at = (e.clientX - r.left) / r.width;
        if (at < 0.2 || at > 0.8) this.r.step(this.way(at > 0.8 ? 1 : -1));
        else ui.barToggle++;
        return;
      }
      if (g.zone === 'next') this.r.step(1);
      else if (g.zone === 'prev') this.r.step(-1);
    };
    // On the window, because a press that began on the page may end over the bar or a menu, or on a
    // line that was rendered again in the meantime.
    addEventListener('pointerup', end, true);
    addEventListener('pointercancel', end, true);
    // Allow a selection to begin only in the book's text. Beside it, a drag moves the track.
    const inText = (t: EventTarget | null) => {
      const n = t as Node | null;
      return !!(n?.nodeType === 3 ? n.parentElement : (n as Element | null))?.closest?.('.track .ln');
    };
    stage.addEventListener('selectstart', e => {
      if (!inText(e.target)) e.preventDefault();
    });
    // A selection made by touch changes while the system's handles are moved. The menu is hidden at
    // each change, and shown when the selection has rested. For a mouse this happens on release.
    let restT = 0;
    document.addEventListener('selectionchange', () => {
      clearTimeout(restT);
      if (GS?.native || this.pointer === 'mouse') return;
      if (ui.chip?.sel) ui.chip = null;
      if (!this.selecting()) return;
      restT = window.setTimeout(() => {
        const sel = this.selected(true);
        if (sel && features.highlights && !ui.dialog) ui.chip = sel;
      }, SETTLED);
    });
    stage.addEventListener('mousedown', e => {
      const t = e.target as Element;
      if (t.closest?.('textarea, input, button, a, label')) return;
      this.r.stage.focus({ preventScroll: true });
      if (!(t.closest?.('.ln') && this.zoneAt(e.clientX) === 'focus')) e.preventDefault();
    });
    // Do not show the browser's menu for a right click. A long touch on the text is allowed,
    // because Android selects text through this event.
    stage.addEventListener('contextmenu', e => {
      if (
        !(e.target as Element).closest?.('textarea') &&
        (this.pointer === 'mouse' || !(e.target as Element).closest?.('.ln'))
      )
        e.preventDefault();
    });
    stage.addEventListener('scroll', () => {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    });

    const track = this.r.surface.track;
    track.addEventListener('focusin', e => {
      stage.scrollLeft = 0;
      const el = (e.target as Element).closest('.col') as HTMLElement | null;
      if (!el) return;
      const col = +el.dataset.col!;
      if (!this.r.focusCols().includes(col)) this.r.go(col);
    });
  }
}
