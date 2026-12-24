/** Measures how this browser positions glyphs: whether it rounds their advances, and how it kerns
 *  across word spaces. The engine then measures text the same way. */
import type { FontFile } from '../core/fonts';
import type { Core, LayoutParams } from '../core/types';

/** Sample strings. The engine returns three widths for each: exact, with advances rounded to whole
 *  px, and with advances rounded to 1/60 px. */
const PROBES = [
  'and the mysterious mixture behaves under the varying experiments of Time',
  'Her flame quickly burned up that light fuel; and, fed from within, soared',
  'WAVY AVA Tokyo affinity office, “quoted” — 1908 minimum illumination',
  // Pairs that some typefaces kern across the space, on one side of it or on both.
  'T A Y V. “W” L’ A T, Yo To Wy y. f r A Ty ’T',
];
/** `round`: advances are rounded to whole px (Chromium on Linux). `appUnits`: to 1/60 px (Firefox).
 *  If both are false they are exact (WebKit, and Chromium with subpixel positioning). For
 *  `spaceKern` and `linkRuns` see `LayoutParams`. */
export interface Calibration {
  round: boolean;
  appUnits: boolean;
  spaceKern: 0 | 1 | 2;
  linkRuns: boolean;
}
const cache = new Map<string, Calibration>();

/** Compares the engine's widths of the samples with the browser's. `host` must have the CSS
 *  variables of the reader's type, so that the samples are drawn as the lines are. */
export async function calibrate(
  core: Core,
  host: HTMLElement,
  p: LayoutParams,
  files: FontFile[],
): Promise<Calibration> {
  const key = JSON.stringify({
    ...p,
    measure: 0,
    rows: 0,
    headRows: 0,
    round: false,
    appUnits: false,
    spaceKern: 0,
    linkRuns: false,
  });
  const hit = cache.get(key);
  if (hit) return hit;
  // Three ways to kern around word spaces (`spaceKern`), each with three ways to round the
  // advances. The one closest to what the browser draws is used.
  const modes = [0, 1, 2] as const;
  const ws = await Promise.all(modes.map(spaceKern => core.probe({ ...p, spaceKern }, PROBES, files)));
  const probe = document.createElement('div');
  probe.className = 'ln';
  probe.style.cssText = `visibility:hidden;left:0;top:0;width:auto;--o:${Math.min(144, Math.max(6, p.size))};font-size:${p.size}px`;
  host.append(probe);
  // The error of each: `spaceKern` × [exact, whole px, 1/60 px].
  const e = Array(9).fill(0);
  PROBES.forEach((t, i) => {
    probe.textContent = t;
    const b = probe.getBoundingClientRect().width;
    ws.forEach((w, m) => {
      for (let q = 0; q < 3; q++) e[3 * m + q] += Math.abs(b - w[3 * i + q]);
    });
  });
  // Whether kerning works across the edge of an element: the same kerned pairs as one string, and
  // with each letter in a span.
  const KERNED = 'AVAWATo”, “TyLTP.';
  probe.textContent = KERNED;
  const whole = probe.getBoundingClientRect().width;
  probe.innerHTML = [...KERNED].map(c => `<span>${c}</span>`).join('');
  const cut = probe.getBoundingClientRect().width;
  const linkRuns = Math.abs(cut - whole) > 0.3;
  probe.remove();
  // If two are equally close, the simpler one is used: the first in the list.
  let best = 0;
  for (let j = 1; j < e.length; j++) if (e[j] < e[best] - 1e-3) best = j;
  const res: Calibration = {
    round: best % 3 === 1,
    appUnits: best % 3 === 2,
    spaceKern: modes[Math.floor(best / 3)],
    linkRuns,
  };
  cache.set(key, res);
  return res;
}
