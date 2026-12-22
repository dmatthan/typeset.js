/** The page's guarantee that no line crosses its margin.
 *
 *  The press breaks lines from a model of how the webview draws text, and the model is
 *  very good (see calibrate.ts), but no model covers every font, renderer and version a
 *  reader may bring. So each column is checked as it is built (ahead of any motion, one
 *  column per frame) and a line that came out wider than its box is brought back inside
 *  by the smallest change that cannot be seen: its word spaces a little tighter, then its
 *  letters a hair closer, and only past both limits a horizontal squeeze. Lines are read
 *  in one pass and written in another, and columns are layout-contained, so the check
 *  costs one layout of one column.
 *
 *  Every correction is counted (`fitStats`): the tests read it, and a model that needs
 *  correcting often is a model with a gap. */

/** Word spaces may tighten by up to this many em each (justification varies them more). */
const MAX_WS_EM = 0.12;
/** Letters may close up by up to this many em each. */
const MAX_LS_EM = 0.025;

export const fitStats = {
  columns: 0,
  lines: 0,
  fixed: 0,
  subpx: 0,
  squeezed: 0,
  maxPx: 0,
  shrunk: 0,
  samples: [] as string[],
};
export function resetFitStats() {
  Object.assign(fitStats, { columns: 0, lines: 0, fixed: 0, subpx: 0, squeezed: 0, maxPx: 0, shrunk: 0, samples: [] });
  counted.clear();
}
/** Lines already counted: a column rebuilt is not a new miss. */
const counted = new Set<string>();

/** Off only to measure what the check costs (self-test). */
export const fitControl = { on: true };

export function fitColumn(col: HTMLElement, fs: number) {
  if (!fitControl.on) return;
  const lines = col.querySelectorAll<HTMLElement>('.ln:not(.brk)');
  fitStats.columns++;
  fitStats.lines += lines.length;
  // read: which lines are wider than their box, and by how much
  const over: [HTMLElement, number][] = [];
  for (const ln of lines) {
    // scrollWidth is whole px (rounded up): a candidate is measured exactly
    if (ln.scrollWidth > ln.clientWidth) {
      const d = past(ln);
      if (d > 0) over.push([ln, d]);
    }
  }
  // display type (chapter heads, title pages, leaves) wraps on its own, but a single word
  // can still be wider than the column: it is set smaller until its text lies within the
  // column's edges (rare: the read below runs only for display type, once per column)
  const disp = col.querySelectorAll<HTMLElement>(
    '.chead .title, .chead .label, .chead .part, .leaf .tl-title, .leaf .tl-sub, .leaf .rc-title, .leaf .el-text, .leaf .co-finis, .leaf .co-title',
  );
  if (disp.length) {
    const box = col.getBoundingClientRect();
    const outside = (el: HTMLElement) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const t = r.getBoundingClientRect();
      return t.width > 0 && (t.left < box.left - 0.5 || t.right > box.right + 0.5);
    };
    for (const el of disp) {
      for (let i = 0; i < 16 && outside(el); i++) {
        el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + 'px';
        fitStats.shrunk++;
      }
    }
  }
  // write: spacing first
  const again: HTMLElement[] = [];
  for (const [ln, d0] of over) {
    // a little more than the deficit, so the line ends inside its box, never on its edge
    const d = d0 + 0.25;
    // an overrun under a quarter pixel cannot be seen: corrected, but not counted as a miss
    const id = `${col.dataset.col}/${ln.dataset.b}/${ln.dataset.s}`;
    const fresh = !counted.has(id);
    counted.add(id);
    if (fresh) {
      if (d0 < 0.25) fitStats.subpx++;
      else fitStats.fixed++;
    }
    fitStats.maxPx = Math.max(fitStats.maxPx, +d0.toFixed(2));
    // a few of the lines the model missed, for diagnosis
    const text = ln.textContent || '';
    if (fresh && d0 >= 0.25 && fitStats.samples.length < 12)
      fitStats.samples.push(
        `${d0.toFixed(2)}px w=${ln.clientWidth} fit=${ln.style.getPropertyValue('--fit') || 0} spaces=${(text.match(/[ \u00a0]/g) || []).length} ${ln.className}: ${ln.innerHTML.slice(0, 160)}`,
      );
    const spaces = (text.match(/[ \u00a0]/g) || []).length;
    const chars = [...text].length;
    let left = d;
    if (spaces) {
      const was = parseFloat(ln.style.getPropertyValue('--fit')) || 0;
      const take = Math.min(left, spaces * MAX_WS_EM * fs);
      ln.style.setProperty('--fit', `${(was - take / spaces).toFixed(3)}px`);
      left -= take;
    }
    if (left > 0.01) {
      const take = Math.min(left, (chars - 1) * MAX_LS_EM * fs);
      if (take) ln.style.setProperty('--lfit', `${(-take / chars).toFixed(3)}px`);
      again.push(ln);
    }
  }
  // a line its word spaces could not save is measured again as it now stands, and squeezed by
  // exactly what remains: letters spaced at all lose their ligatures (whose letters
  // apart can be wider), and one unbreakable string may be past both limits
  for (const ln of again) {
    const d = past(ln),
      w = widthOf(ln);
    if (d <= 0) continue;
    fitStats.squeezed++;
    ln.style.transformOrigin = ln.classList.contains('rtl') ? '100% 0' : '0 0';
    ln.style.transform = `scaleX(${((w - 0.75) / (w + d)).toFixed(4)})`;
  }
}

/** Where a line's text is drawn, the hyphen of a hyphenated one with it: no range reaches a
 *  pseudo-element, nor is its width ever said, so the same hyphen stands in for it. */
function drawn(ln: HTMLElement): DOMRect {
  const r = document.createRange();
  if (!ln.classList.contains('hy')) {
    r.selectNodeContents(ln);
    return r.getBoundingClientRect();
  }
  const hyphen = document.createElement('span');
  hyphen.textContent = '-';
  ln.classList.remove('hy');
  ln.append(hyphen);
  r.selectNodeContents(ln);
  const box = r.getBoundingClientRect();
  hyphen.remove();
  ln.classList.add('hy');
  return box;
}

/** The width a line was given (at a fractional display scale its box's is not quite it). */
const widthOf = (ln: HTMLElement) => parseFloat(ln.style.width) || ln.offsetWidth;

/** How far a line's text ends past its box, px, as drawn (less than 0: inside it): on the
 *  right, or the left where it is written right to left. (From where the line starts, which
 *  a squeeze keeps; a bullet hangs before that, and is no part of it.) */
function past(ln: HTMLElement): number {
  const box = ln.getBoundingClientRect(),
    text = drawn(ln);
  return (ln.classList.contains('rtl') ? box.right - text.left : text.right - box.left) - widthOf(ln);
}

/** What the reader would see of it. Zero for every line is the rule. */
export const residual = (ln: HTMLElement): number => Math.max(0, past(ln));
