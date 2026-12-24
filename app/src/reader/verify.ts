/** The page's guarantee that no line crosses its margin, but for the marks hung there.
 *
 *  The press breaks lines from a model of how the browser draws text, and the model is
 *  very good (see calibrate.ts), but no model covers every font, renderer and version a
 *  reader may bring. So each column is checked as it is built (ahead of any motion, one
 *  column per frame) and a line that came out wider than its box is brought back inside
 *  by the smallest change that cannot be seen: its word spaces a little tighter, then its
 *  letters a hair closer, and only past both limits a horizontal squeeze. Lines are read
 *  in one pass and written in another, and columns are layout-contained, so the check
 *  costs one layout of one column.
 *
 *  A line it corrects has how far it was past its box, in px, as `data-past`, which the tests and
 *  bench/fidelity.mjs read. */

/** Word spaces may tighten by up to this many em each (justification varies them more). */
const MAX_WS_EM = 0.12;
/** Letters may close up by up to this many em each. */
const MAX_LS_EM = 0.025;

export function fitColumn(col: HTMLElement, fs: number) {
  const lines = col.querySelectorAll<HTMLElement>('.ln:not(.brk)');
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
    '.chead .title, .chead .label, .chead .part, .leaf .tl-title, .leaf .tl-sub, .leaf .co-finis, .leaf .co-title',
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
      for (let i = 0; i < 16 && outside(el); i++)
        el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + 'px';
    }
  }
  // write: spacing first
  const again: HTMLElement[] = [];
  for (const [ln, d0] of over) {
    // a little more than the deficit, so the line ends inside its box, never on its edge
    const d = d0 + 0.25;
    ln.dataset.past = d0.toFixed(2);
    const text = ln.textContent || '';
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
