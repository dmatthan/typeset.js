/** Resolves the theme for light or dark, prepares its fonts and the calibration, computes the
 *  parameters for the engine, and sets the styles on the page. */
import { edges } from '../core/edges';
import type { LayoutParams } from '../core/types';
import { metrics, type Look, type Metrics } from './geometry';
import { calibrate } from './calibrate';
import { facesReady } from './faces';
import { whenIdle } from '../core/env';
import { settings, SIZES } from './settings.svelte';
import { themeById, resolve, type Resolved } from './themes.svelte';
import { paletteVars, PALETTE, setVars, typeVars } from './paint';
import { ui } from '../state.svelte';
import type { Reader } from './reader.svelte';

export class Appearance {
  /** The look on the page. It changes only together with the text (`Reader.commit`). */
  look: Resolved = resolve(themeById(settings.theme), false);
  /** How this browser positions glyphs, as measured by calibrate.ts (`Calibration`). */
  round = false;
  appUnits = false;
  spaceKern: 0 | 1 | 2 = 0;
  linkRuns = false;
  constructor(private r: Reader) {}

  isDark() {
    if (settings.appearance !== 'auto') return settings.appearance === 'dark';
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /** The look that the settings ask for now. */
  wanted() {
    return resolve(themeById(settings.theme), this.isDark());
  }

  /** Sets the styles of `look` on the page: the appearance and the type on the root element, and
   *  the theme's colours on the reader and its menus, panels and dialogs. The type is on the root
   *  so that a calibration probe anywhere is drawn as the lines are. Call this only in the frame in
   *  which the text laid out for `look` is displayed (`Reader.commit`), or for a look that needs
   *  no new layout (`themeChanged`). */
  paint(look: Resolved) {
    const root = document.documentElement,
      stage = this.r.stage;
    if (settings.appearance === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', settings.appearance);
    this.look = look;
    const el = stage?.closest<HTMLElement>('.look');
    if (el) {
      const pal = paletteVars(look.palette, this.isDark(), matchMedia('(prefers-contrast: more)').matches);
      if (pal) setVars(el, pal);
      else for (const k of PALETTE) el.style.removeProperty(k);
    }
    // Rich blocks are drawn in dark ink, so CSS inverts them on dark paper (reader.css).
    stage?.parentElement?.classList.toggle('dark-paper', this.isDark());
    root.classList.toggle('synth-sc', look.synthSc);
    setVars(root, typeVars(look, this.r.M?.fs ?? 20));
    this.paintEdges(0);
  }

  /** Sets the colour around the page (core/edges.ts) to that of the surface in view, over `ms`. */
  paintEdges(ms: number) {
    const c = ui.lightbox ? '#0c0d11' : ui.open ? (this.look.palette?.paper ?? 'var(--paper)') : 'var(--ground)';
    edges(c, ms);
  }

  /** Repaints when only the colours have changed, for example between light and dark. A theme, a
   *  typeface or an option changes the layout too, and goes through `Reader.settingsChanged`. */
  themeChanged() {
    this.paint(this.wanted());
  }

  /** The parts of `look` that the geometry depends on (geometry.ts). */
  lookGeom(look = this.look): Look {
    const o = look.options;
    return { size: look.size, lineSpacing: o.lineSpacing, margins: o.margins };
  }

  /** The engine's layout parameters for the look `L` at the geometry `M`, in this browser. */
  params(M: Metrics, L = this.look): LayoutParams {
    const o = L.options;
    // Text is justified on narrow columns too, such as a phone's, as in Apple Books. Hyphenation
    // and the choice of line breaks keep the word spaces even.
    return {
      size: M.fs,
      measure: M.colW,
      rows: M.rows,
      headRows: M.headRows,
      lh: M.lh,
      justify: o.justify,
      hyphenate: o.hyphenate,
      round: this.round,
      appUnits: this.appUnits,
      font: L.chain,
      sans: L.theme.type.fallback === 'sans',
      wght: L.wght,
      bold: L.bold,
      ls: +((o.charSpacing / 100) * M.fs).toFixed(3),
      ws: +((o.wordSpacing / 100) * M.fs).toFixed(3),
      axes: L.axes,
      spaceKern: this.spaceKern,
      linkRuns: this.linkRuns,
    };
  }

  /** Measures how this browser draws `look` at `M`, and keeps the result for the next layouts. */
  async calibrate(look: Resolved, M: Metrics) {
    const cal = await this.calibrateFor(look, M);
    this.round = cal.round;
    this.appUnits = cal.appUnits;
    this.spaceKern = cal.spaceKern;
    this.linkRuns = cal.linkRuns;
  }

  /** Calibrates `look` at `M` in an element of its own, so that the page keeps its style. The
   *  element is in the body, because the reader is hidden until a book opens, and text in a hidden
   *  element has no width. */
  private async calibrateFor(look: Resolved, M: Metrics) {
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none';
    setVars(host, typeVars(look, M.fs));
    document.body.append(host);
    try {
      // Only the theme's upright typeface is measured.
      const files = await facesReady(look, []);
      return await calibrate(this.r.core, host, { ...this.params(M, look), round: false, appUnits: false }, files);
    } finally {
      host.remove();
    }
  }

  /** Calibrates the next smaller and the next larger size while the browser is idle. Without this,
   *  the calibration takes 11 to 30 ms of the time that a change of size needs. */
  calibrateNeighbours() {
    const i = SIZES.indexOf(this.r.M.fs);
    const next = [SIZES[i - 1], SIZES[i + 1]].filter((s): s is number => s !== undefined && i >= 0);
    whenIdle(() => void this.calibrateSizes(next), 400);
  }

  private async calibrateSizes(sizes: number[]) {
    for (const size of sizes) await this.calibrateFor(this.look, this.r.measure(size)).catch(() => {});
  }

  /** Calibrates the current theme once, before any book is opened. */
  async prewarm() {
    const look = this.wanted();
    this.paint(look);
    await facesReady(look, []);
    if (this.r.opened) return;
    await this.calibrateFor(
      look,
      metrics(Math.max(640, window.innerWidth), Math.max(480, window.innerHeight), this.lookGeom(look)),
    ).catch(() => {});
  }
}
